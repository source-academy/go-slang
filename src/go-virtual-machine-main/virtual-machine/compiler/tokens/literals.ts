import { Compiler } from '../../executor'
import {
  FuncBlockInstruction,
  JumpInstruction,
  LoadArrayInstruction,
  LoadConstantInstruction,
  LoadDefaultInstruction,
  LoadFuncInstruction,
  LoadSliceInstruction,
  LoadVariableInstruction,
  ReturnInstruction,
  StoreArrayElementInstruction,
  StoreStructFieldInstruction,
} from '../../executor/instructions'
import { Type } from '../../executor/typing'
import { ArrayType } from '../../executor/typing/array_type'
import { DeclaredType } from '../../executor/typing/declared_type'
import { Float64Type } from '../../executor/typing/float64_type'
import { FunctionType } from '../../executor/typing/function_type'
import { Int64Type } from '../../executor/typing/int64_type'
import { ReturnType } from '../../executor/typing/return_type'
import { SliceType } from '../../executor/typing/slice_type'
import { StringType } from '../../executor/typing/string_type'
import { StructType } from '../../executor/typing/struct_type'

import { Token, TokenLocation } from './base'
import { BlockToken } from './block'
import { ExpressionToken, PrimaryExpressionToken } from './expressions'
import {
  ArrayTypeToken,
  DeclaredTypeToken,
  FunctionTypeToken,
  SliceTypeToken,
  StructTypeToken,
  TypeToken,
} from './type'

export abstract class LiteralToken extends Token {
  constructor(sourceLocation: TokenLocation, public value: number | string) {
    super('literal', sourceLocation)
  }

  static is(token: Token): token is LiteralToken {
    return token.type === 'literal'
  }
}

export class IntegerLiteralToken extends LiteralToken {
  /** Tokenize an integer literal in the given base. */
  static fromSource(sourceLocation: TokenLocation, str: string, base: number) {
    // Golang numbers can be underscore delimited.
    const value = parseInt(str.replace('_', ''), base)
    return new IntegerLiteralToken(sourceLocation, value)
  }

  getValue(): number {
    return this.value as number
  }

  override compileUnchecked(compiler: Compiler): Type {
    // may need to change so that it can be a float as well
    this.pushInstruction(
      compiler,
      new LoadConstantInstruction(this.value, new Int64Type()),
    )
    return new Int64Type()
  }
}

export class FloatLiteralToken extends LiteralToken {
  /** Tokenize a float literal. */
  static fromSource(sourceLocation: TokenLocation, str: string) {
    const value = parseFloat(str)
    return new FloatLiteralToken(sourceLocation, value)
  }

  getValue(): number {
    return this.value as number
  }

  override compileUnchecked(compiler: Compiler): Type {
    this.pushInstruction(
      compiler,
      new LoadConstantInstruction(this.value, new Float64Type()),
    )
    return new Float64Type()
  }
}

export class StringLiteralToken extends LiteralToken {
  /** Tokenize a raw string literal. */
  static fromSourceRaw(sourceLocation: TokenLocation, str: string) {
    // Carriage returns are discarded from raw strings.
    str = str.replaceAll('\r', '')
    return new StringLiteralToken(sourceLocation, str)
  }

  /** Tokenize an interpreted string literal. */
  static fromSourceInterpreted(sourceLocation: TokenLocation, str: string) {
    return new StringLiteralToken(sourceLocation, str)
  }

  getValue(): string {
    return this.value as string
  }

  override compileUnchecked(compiler: Compiler): Type {
    this.pushInstruction(
      compiler,
      new LoadConstantInstruction(this.value, new StringType()),
    )
    return new StringType()
  }
}

export class FunctionLiteralToken extends Token {
  constructor(
    sourceLocation: TokenLocation,
    public signature: FunctionTypeToken,
    public body: BlockToken,
  ) {
    super('function_literal', sourceLocation)
  }

  override compileUnchecked(compiler: Compiler): Type {
    compiler.context.push_env()
    const jump_instr = new JumpInstruction()
    this.pushInstruction(compiler, jump_instr)
    const func_start = compiler.instructions.length
    const block_instr = new FuncBlockInstruction(
      this.signature.parameters.length,
    )
    this.pushInstruction(compiler, block_instr)

    const signatureType = this.signature.compile(compiler) as FunctionType
    compiler.type_environment = compiler.type_environment.extend()
    compiler.type_environment.updateReturnType(signatureType.results)

    let cnt = 0
    for (const param of this.signature.parameters) {
      const name = param.identifier || (cnt++).toString()
      compiler.context.env.declare_var(name)
      compiler.type_environment.addType(name, param.type.compile(compiler))
    }

    let hasReturn = false
    for (const sub_token of this.body.statements) {
      const statementType = sub_token.compile(compiler)
      hasReturn ||= statementType instanceof ReturnType
    }
    const vars = compiler.context.env.get_frame()
    block_instr.set_frame(
      vars.map((name) => compiler.type_environment.get(name)),
    )
    block_instr.set_identifiers(vars)
    compiler.type_environment = compiler.type_environment.pop()
    compiler.context.pop_env()

    this.pushInstruction(compiler, new ReturnInstruction())
    jump_instr.set_addr(compiler.instructions.length)
    this.pushInstruction(compiler, new LoadFuncInstruction(func_start))

    if (!hasReturn && signatureType.results.types.length > 0) {
      throw new Error(`Missing return.`)
    }
    return signatureType
  }
}

export class LiteralValueToken extends Token {
  constructor(
    sourceLocation: TokenLocation,
    public elements: (LiteralValueToken | ExpressionToken)[],
  ) {
    super('literal_value', sourceLocation)
  }

  override compileUnchecked(_compiler: Compiler): Type {
    throw new Error(
      'Do not use LiteralValueToken.compile, instead use LiteralValueToken.compileWithType',
    )
  }

  //! TODO(#124): (P5) It is extremely weird to define a separate compilation method,
  //! but we need the extra type information here. How to fix this?
  compileWithType(compiler: Compiler, type: Type) {
    if (type instanceof ArrayType) {
      if (this.elements.length > type.length) {
        throw new Error(
          `Array literal has ${this.elements.length} elements but only expected ${type.length}, in type ${type}.`,
        )
      }
      let length = 0
      let baseType = type.element
      while (baseType instanceof ArrayType) {
        if (length === 0) {
          length = baseType.length
        } else {
          length *= baseType.length
        }
        baseType = baseType.element
      }
      let offset = 0
      // we want the array to be contiguous in memory, so we count them in sequence, even if the array is
      // multi-dimensional
      if (
        offset === 0 &&
        compiler.instructions[compiler.instructions.length - 1] instanceof
          StoreArrayElementInstruction
      ) {
        offset +=
          (
            compiler.instructions[
              compiler.instructions.length - 1
            ] as StoreArrayElementInstruction
          ).index + 1
      } else if (
        offset === 0 &&
        compiler.instructions[compiler.instructions.length - 1] instanceof
          StoreStructFieldInstruction
      ) {
        offset +=
          (
            compiler.instructions[
              compiler.instructions.length - 1
            ] as StoreStructFieldInstruction
          ).index + 1
      }
      for (const element of this.elements) {
        this.compileElement(compiler, type.element, element, 'array literal')
        // load element in actual array and then store element
        offset = handleInstructions(compiler, type, offset)
      }
      for (let i = 0; i < type.length - this.elements.length; i++) {
        // Ran out of literal values, use the default values.
        if (length === 0) {
          // 1D array
          this.pushInstruction(
            compiler,
            new LoadDefaultInstruction(type.element),
          )
          // load element in actual array and then store element
          offset = handleInstructions(compiler, type, offset)
        } else {
          // more than 1 dimensional to correct the number of default instructions
          for (let j = 0; j < length; j++) {
            this.pushInstruction(compiler, new LoadDefaultInstruction(baseType))
            this.pushInstruction(
              compiler,
              new LoadVariableInstruction(0, 0, '', type),
            )
            if (
              compiler.instructions[compiler.instructions.length - 3] instanceof
              StoreArrayElementInstruction
            ) {
              offset =
                1 +
                (
                  compiler.instructions[
                    compiler.instructions.length - 3
                  ] as StoreArrayElementInstruction
                ).index
            } else if (
              compiler.instructions[compiler.instructions.length - 3] instanceof
              StoreStructFieldInstruction
            ) {
              offset =
                1 +
                (
                  compiler.instructions[
                    compiler.instructions.length - 3
                  ] as StoreStructFieldInstruction
                ).index
            }
            // load element in actual array and then store element
            this.pushInstruction(
              compiler,
              new StoreArrayElementInstruction(offset, false),
            )
            offset++
          }
        }
      }
    } else if (type instanceof SliceType) {
      for (const element of this.elements) {
        this.compileElement(compiler, type.element, element, 'slice literal')
      }
      const sliceLength = this.elements.length
      this.pushInstruction(
        compiler,
        new LoadArrayInstruction(sliceLength, type),
        new LoadConstantInstruction(0, new Int64Type()),
        new LoadConstantInstruction(sliceLength, new Int64Type()),
        new LoadSliceInstruction(),
      )
    } else if (type instanceof DeclaredType) {
      let actualType = type.type[0]
      while (actualType instanceof DeclaredType) {
        actualType = actualType.type[0]
      }
      let offset = 0
      if (
        offset === 0 &&
        compiler.instructions[compiler.instructions.length - 1] instanceof
          StoreArrayElementInstruction
      ) {
        offset +=
          (
            compiler.instructions[
              compiler.instructions.length - 1
            ] as StoreArrayElementInstruction
          ).index + 1
      } else if (
        offset === 0 &&
        compiler.instructions[compiler.instructions.length - 1] instanceof
          StoreStructFieldInstruction
      ) {
        offset +=
          (
            compiler.instructions[
              compiler.instructions.length - 1
            ] as StoreStructFieldInstruction
          ).index + 1
      }
      if (actualType instanceof StructType) {
        for (let i = 0; i < this.elements.length; i++) {
          this.compileElement(
            compiler,
            [...actualType.fields.values()][i],
            this.elements[i],
            'array literal',
          )
          // load field in actual struct and then store field
          offset = handleInstructions(compiler, type, offset)
        }
        for (
          let i = 0;
          i < [...actualType.fields.values()].length - this.elements.length;
          i++
        ) {
          // Ran out of literal values, use the default values.
          this.pushInstruction(
            compiler,
            new LoadDefaultInstruction([...actualType.fields.values()][i]),
          )
          // load field in actual struct and then store field
          offset = handleInstructions(compiler, type, offset)
        }
      }
    } else {
      throw new Error('Parser Bug: Type of literal value is not supported.')
    }
  }

  /** Compile an element and check that it matches the given type.
   * typeName is the name of the structure (e.g. array literal) for the error message. */
  private compileElement(
    compiler: Compiler,
    type: Type,
    element: LiteralValueToken | ExpressionToken,
    typeName: string,
  ) {
    if (element instanceof LiteralValueToken) {
      element.compileWithType(compiler, type)
    } else {
      let actualType = element.compile(compiler)
      // make untyped element match the required type
      let finalType = type
      if (
        element instanceof PrimaryExpressionToken &&
        (element as PrimaryExpressionToken).operand.type === 'literal' &&
        type instanceof DeclaredType
      ) {
        let nextType = (type as DeclaredType).type[0]
        while (nextType instanceof DeclaredType) {
          finalType = nextType
          nextType = (finalType as DeclaredType).type[0]
        }
        if (actualType.assignableBy(nextType)) {
          actualType = type
        }
      }
      if (!type.equals(actualType)) {
        throw new Error(
          `Cannot use ${actualType} as ${type} value in ${typeName}.`,
        )
      }
    }
  }
}

export class ArrayLiteralToken extends Token {
  constructor(
    sourceLocation: TokenLocation,
    public arrayType: ArrayTypeToken,
    public body: LiteralValueToken,
  ) {
    super('array_literal', sourceLocation)
  }

  override compileUnchecked(compiler: Compiler): Type {
    const type = this.arrayType.compile(compiler)
    this.body.compileWithType(compiler, type)
    return type
  }
}

export class SliceLiteralToken extends Token {
  constructor(
    sourceLocation: TokenLocation,
    public sliceType: SliceTypeToken,
    public body: LiteralValueToken,
  ) {
    super('slice_literal', sourceLocation)
  }

  override compileUnchecked(compiler: Compiler): Type {
    const type = this.sliceType.compile(compiler)
    this.body.compileWithType(compiler, type)
    return type
  }
}

export class StructLiteralToken extends Token {
  constructor(
    sourceLocation: TokenLocation,
    public fieldType: TypeToken,
    public body: LiteralValueToken,
  ) {
    super('struct_literal', sourceLocation)
  }

  override compileUnchecked(compiler: Compiler): Type {
    // anonymous structs
    const struct = this.fieldType.compile(compiler)
    if (this.fieldType instanceof StructTypeToken) {
      for (let i = 0; i < this.body.elements.length; i++) {
        for (let j = 0; j < this.fieldType.fields.length; j++) {
          for (
            let k = 0;
            k < Object.values(this.fieldType.fields[j])[0].length;
            k++
          ) {
            const hasKey = Object.keys(this.body.elements[i])[0] === 'key'
            const valueType = hasKey
              ? Object.values(this.body.elements[i])[1].compile(compiler)
              : this.body.elements[i].compile(compiler)
            let fieldType = Object.values(this.fieldType.fields[j])[1].compile(
              compiler,
            )
            let index = j
            if (hasKey) {
              // if it is a keyed field, we find the index and type
              let fieldName = undefined
              const key = Object.values(this.body.elements[i])[0].identifier
              const structFields = this.fieldType.fields

              for (let a = 0; a < structFields.length; a++) {
                const name = Object.values(structFields[a])[0][0].identifier
                if (name === key) {
                  fieldType = Object.values(structFields[a])[1].compile(
                    compiler,
                  )
                  fieldName = name
                  index = a
                  break
                }
              }
              if (fieldName === undefined) {
                throw new Error('Value type does not match field type.')
              }
            }
            if (!valueType.assignableBy(fieldType)) {
              // in case of untyped literals, we match it to the declared type
              // however, the literal must still be compatible with the declared type
              if (
                (this.body.elements[i] as PrimaryExpressionToken)
                  .operand instanceof LiteralToken
              ) {
                let baseType = fieldType
                while (baseType instanceof DeclaredType) {
                  baseType = baseType.type[0]
                }
                if (!baseType.assignableBy(valueType)) {
                  throw new Error('Value type does not match field type.')
                }
              } else {
                throw new Error('Value type does not match field type.')
              }
            }
            if (hasKey) {
              // instructions handling in the case where field is keyed
              if (
                compiler.instructions[
                  compiler.instructions.length - 2
                ] instanceof StoreStructFieldInstruction
              ) {
                // continue on from previous index
                // TODO(#44): Change this completely to handle nested structs/arrays correctly
                let place = 0
                for (let i = 0; i < index; i++) {
                  if (
                    Object.values(this.body.elements[i])[1] instanceof
                      PrimaryExpressionToken &&
                    Object.values(this.body.elements[i])[1].operand instanceof
                      StructLiteralToken
                  ) {
                    place += fieldCounterStruct(
                      Object.values(this.body.elements[i])[1].operand,
                      0,
                    )
                  } else if (
                    Object.values(this.body.elements[i])[1] instanceof
                    LiteralValueToken
                  ) {
                    place += fieldCounterLiteral(
                      Object.values(this.body.elements[i])[1],
                      0,
                    )
                  }
                }
                if (place > 0) place--
                if (
                  !(fieldType instanceof ArrayType) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreArrayElementInstruction
                  ) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreStructFieldInstruction
                  )
                ) {
                  // instruction correction to ensure that struct fields are stored correctly
                  this.pushInstruction(
                    compiler,
                    new LoadVariableInstruction(0, 0, '', struct),
                  )
                  this.pushInstruction(
                    compiler,
                    new StoreStructFieldInstruction(
                      index + place,
                      i,
                      hasKey,
                      false,
                    ),
                  )
                }
              } else {
                // handle the case of nested struct/array to remove excessive instructions
                // TODO(#44): Change this completely to handle nested structs/arrays correctly
                if (
                  !(fieldType instanceof ArrayType) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreArrayElementInstruction
                  ) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreStructFieldInstruction
                  )
                ) {
                  // instruction correction to ensure that struct fields are stored correctly
                  this.pushInstruction(
                    compiler,
                    new LoadVariableInstruction(0, 0, '', struct),
                  )
                  this.pushInstruction(
                    compiler,
                    new StoreStructFieldInstruction(index, i, hasKey, false),
                  )
                }
              }
            } else {
              // if it is not keyed
              if (
                compiler.instructions[
                  compiler.instructions.length - 2
                ] instanceof StoreStructFieldInstruction
              ) {
                // continue on from previous index
                // TODO(#44): Change this completely to handle nested structs/arrays correctly
                if (
                  !(fieldType instanceof ArrayType) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreArrayElementInstruction
                  ) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreStructFieldInstruction
                  )
                ) {
                  // instruction correction to ensure that struct fields are stored correctly
                  this.pushInstruction(
                    compiler,
                    new LoadVariableInstruction(0, 0, '', struct),
                  )
                  this.pushInstruction(
                    compiler,
                    new StoreStructFieldInstruction(
                      1 +
                        (
                          compiler.instructions[
                            compiler.instructions.length - 3
                          ] as StoreStructFieldInstruction
                        ).index,
                      i,
                      hasKey,
                      false,
                    ),
                  )
                }
              } else if (
                compiler.instructions[
                  compiler.instructions.length - 2
                ] instanceof StoreArrayElementInstruction
              ) {
                // continue on from previous index
                // TODO(#44): Change this completely to handle nested structs/arrays correctly
                if (
                  !(fieldType instanceof ArrayType) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreArrayElementInstruction
                  ) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreStructFieldInstruction
                  )
                ) {
                  // instruction correction to ensure that struct fields are stored correctly
                  this.pushInstruction(
                    compiler,
                    new LoadVariableInstruction(0, 0, '', struct),
                  )
                  this.pushInstruction(
                    compiler,
                    new StoreStructFieldInstruction(
                      1 +
                        (
                          compiler.instructions[
                            compiler.instructions.length - 3
                          ] as StoreArrayElementInstruction
                        ).index,
                      i,
                      hasKey,
                      false,
                    ),
                  )
                }
              } else {
                // handle the case of nested struct/array to remove excessive instructions
                // TODO(#44): Change this completely to handle nested structs/arrays correctly
                if (
                  !(fieldType instanceof ArrayType) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreArrayElementInstruction
                  ) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreStructFieldInstruction
                  )
                ) {
                  // instruction correction to ensure that struct fields are stored correctly
                  this.pushInstruction(
                    compiler,
                    new LoadVariableInstruction(0, 0, '', struct),
                  )
                  this.pushInstruction(
                    compiler,
                    new StoreStructFieldInstruction(i, i, hasKey, false),
                  )
                }
              }
            }
            i++
          }
        }
      }
    } else if (this.fieldType instanceof DeclaredTypeToken) {
      // explicitly type-declared structs
      const struct = compiler.context.env.find_type(this.fieldType.name)[0]
      if (struct instanceof StructType) {
        for (let i = 0; i < this.body.elements.length; i++) {
          let fieldType = [...struct.fields.values()][i]
          let hasKey = Object.keys(this.body.elements[i])[0] === 'key'
          let valueType = undefined
          // compile struct values separately if nested struct and outer struct is keyed
          // TODO(#44): Change this completely to handle nested structs/arrays correctly
          if (
            hasKey &&
            Object.values(this.body.elements[i])[1] instanceof LiteralValueToken
          ) {
            const map = new Map<string, Type>()
            const names = [...struct.fields.values()]
            for (
              let j = 0;
              j < Object.values(this.body.elements[i])[1].elements.length;
              j++
            ) {
              const type = names[j]
              if (
                type instanceof DeclaredType &&
                type.type[0] instanceof StructType
              ) {
                map.set(
                  [...type.type[0].fields.keys()][j],
                  Object.values(this.body.elements[i])[1].elements[j].compile(
                    compiler,
                  ),
                )
                hasKey = true
              } else {
                map.set(
                  '',
                  Object.values(this.body.elements[i])[1].elements[j].compile(
                    compiler,
                  ),
                )
                hasKey = false
              }
              if (
                compiler.instructions[
                  compiler.instructions.length - 2
                ] instanceof StoreStructFieldInstruction
              ) {
                // continue on from previous index and handle the case of nested struct/array
                // to remove excessive instructions
                // TODO(#44): Change this completely to handle nested structs/arrays correctly
                if (
                  !(fieldType instanceof ArrayType) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreArrayElementInstruction
                  ) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreStructFieldInstruction
                  )
                ) {
                  // instruction correction to ensure that struct fields are stored correctly
                  this.pushInstruction(
                    compiler,
                    new LoadVariableInstruction(0, 0, '', struct),
                  )
                  if (hasKey) {
                    // handle the case where the inner fields are keyed
                    const index = [...struct.fields.keys()].indexOf(
                      Object.values(this.body.elements[i])[0].identifier,
                    )
                    let place = 0
                    for (let i = 0; i < index; i++) {
                      const field = [...struct.fields.values()][i]
                      if (
                        field instanceof DeclaredType &&
                        field.type[0] instanceof StructType
                      ) {
                        place += [...field.type[0].fields.values()].length
                      } else {
                        place++
                      }
                    }
                    if (place > 0) place--
                    this.pushInstruction(
                      compiler,
                      new StoreStructFieldInstruction(
                        index + place,
                        j,
                        hasKey,
                        false,
                      ),
                    )
                  } else {
                    // handle the case where the inner fields are not keyed
                    this.pushInstruction(
                      compiler,
                      new StoreStructFieldInstruction(
                        1 +
                          (
                            compiler.instructions[
                              compiler.instructions.length - 3
                            ] as StoreStructFieldInstruction
                          ).index,
                        j,
                        hasKey,
                        false,
                      ),
                    )
                  }
                }
              } else {
                // handle the case of nested struct/array to remove excessive instructions
                // TODO(#44): Change this completely to handle nested structs/arrays correctly
                if (
                  !(fieldType instanceof ArrayType) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreArrayElementInstruction
                  ) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreStructFieldInstruction
                  )
                ) {
                  // instruction correction to ensure that struct fields are stored correctly
                  this.pushInstruction(
                    compiler,
                    new LoadVariableInstruction(0, 0, '', struct),
                  )
                  this.pushInstruction(
                    compiler,
                    new StoreStructFieldInstruction(j, j, hasKey, false),
                  )
                }
              }
            }
            valueType = new StructType(map)
            continue
          } else if (
            !hasKey &&
            this.body.elements[i] instanceof LiteralValueToken
          ) {
            // compile struct values separately if nested struct and outer struct is not keyed
            // TODO(#44): Change this completely to handle nested structs/arrays correctly
            const map = new Map<string, Type>()
            const names = [...struct.fields.values()]
            for (
              let j = 0;
              j < (this.body.elements[i] as LiteralValueToken).elements.length;
              j++
            ) {
              const type = names[i]
              if (
                type instanceof DeclaredType &&
                type.type[0] instanceof StructType
              ) {
                map.set(
                  [...type.type[0].fields.keys()][j],
                  Object.values(this.body.elements[i])[1].elements[j].compile(
                    compiler,
                  ),
                )
                hasKey = true
              } else {
                map.set(
                  '',
                  Object.values(this.body.elements[i])[1].elements[j].compile(
                    compiler,
                  ),
                )
                hasKey = false
              }
              if (
                compiler.instructions[
                  compiler.instructions.length - 2
                ] instanceof StoreStructFieldInstruction
              ) {
                // continue on from previous index and handle the case of nested struct/array
                // to remove excessive instructions
                // TODO(#44): Change this completely to handle nested structs/arrays correctly
                if (
                  !(fieldType instanceof ArrayType) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreArrayElementInstruction
                  ) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreStructFieldInstruction
                  )
                ) {
                  // instruction correction to ensure that struct fields are stored correctly
                  this.pushInstruction(
                    compiler,
                    new LoadVariableInstruction(0, 0, '', struct),
                  )
                  this.pushInstruction(
                    compiler,
                    new StoreStructFieldInstruction(
                      1 +
                        (
                          compiler.instructions[
                            compiler.instructions.length - 3
                          ] as StoreStructFieldInstruction
                        ).index,
                      j,
                      hasKey,
                      false,
                    ),
                  )
                }
              } else {
                // handle the case of nested struct/array to remove excessive instructions
                // TODO(#44): Change this completely to handle nested structs/arrays correctly
                if (
                  !(fieldType instanceof ArrayType) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreArrayElementInstruction
                  ) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreStructFieldInstruction
                  )
                ) {
                  // instruction correction to ensure that struct fields are stored correctly
                  this.pushInstruction(
                    compiler,
                    new LoadVariableInstruction(0, 0, '', struct),
                  )
                  this.pushInstruction(
                    compiler,
                    new StoreStructFieldInstruction(j, j, hasKey, false),
                  )
                }
              }
            }
            valueType = new StructType(map)
            continue
          } else if (hasKey) {
            // not nested struct but struct fields are keyed
            // get the correct input type instead of just using the default ordering
            valueType = Object.values(this.body.elements[i])[1].compile(
              compiler,
            )
          } else {
            // use default ordering since not keyed
            valueType = this.body.elements[i].compile(compiler)
          }
          if (hasKey) {
            // get the actual required type since it might not match if it is keyed
            let fieldName = undefined
            const key = Object.values(this.body.elements[i])[0].identifier
            for (const [k, v] of struct.fields) {
              if (k === key) {
                fieldType = v
                fieldName = k
                break
              }
            }
            if (fieldName === undefined) {
              throw new Error('Value type does not match field type.')
            }
          }
          if (!valueType.assignableBy(fieldType)) {
            // handle untyped literals since they can be assigned to declared types
            // if they are compatible
            if (
              (this.body.elements[i] as PrimaryExpressionToken)
                .operand instanceof LiteralToken
            ) {
              let baseType = fieldType
              while (baseType instanceof DeclaredType) {
                baseType = baseType.type[0]
              }
              if (!baseType.assignableBy(valueType)) {
                throw new Error('Value type does not match field type.')
              }
            } else if (
              (
                Object.values(
                  this.body.elements[i],
                )[1] as PrimaryExpressionToken
              ).operand instanceof LiteralToken
            ) {
              let baseType = fieldType
              while (baseType instanceof DeclaredType) {
                baseType = baseType.type[0]
              }
              if (!baseType.assignableBy(valueType)) {
                throw new Error('Value type does not match field type.')
              }
            } else if (this.body instanceof LiteralValueToken) {
              let baseType = fieldType
              while (baseType instanceof DeclaredType) {
                baseType = baseType.type[0]
              }
              if (!baseType.assignableBy(valueType)) {
                throw new Error('Value type does not match field type.')
              }
            } else {
              throw new Error('Value type does not match field type.')
            }
          }
          if (
            !(
              fieldType instanceof StructType || valueType instanceof StructType
            )
          ) {
            if (hasKey) {
              // handle the case where fields are keyed
              // TODO(#44): Change this completely to handle nested structs/arrays correctly
              const index = [...struct.fields.keys()].indexOf(
                Object.values(this.body.elements[i])[0].identifier,
              )
              if (
                compiler.instructions[
                  compiler.instructions.length - 2
                ] instanceof StoreStructFieldInstruction
              ) {
                // continue on from previous index
                // TODO(#44): Change this completely to handle nested structs/arrays correctly
                let place = 0
                for (let i = 0; i < index; i++) {
                  if (
                    Object.values(this.body.elements[i])[1] instanceof
                      PrimaryExpressionToken &&
                    Object.values(this.body.elements[i])[1].operand instanceof
                      StructLiteralToken
                  ) {
                    place += fieldCounterStruct(
                      Object.values(this.body.elements[i])[1].operand,
                      0,
                    )
                  } else if (
                    Object.values(this.body.elements[i])[1] instanceof
                    LiteralValueToken
                  ) {
                    place += fieldCounterLiteral(
                      Object.values(this.body.elements[i])[1],
                      0,
                    )
                  }
                }
                if (place > 0) place--
                if (
                  // handle the case of nested struct/array to remove excessive instructions
                  // TODO(#44): Change this completely to handle nested structs/arrays correctly
                  !(fieldType instanceof ArrayType) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreArrayElementInstruction
                  ) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreStructFieldInstruction
                  )
                ) {
                  // instruction correction to ensure that struct fields are stored correctly
                  this.pushInstruction(
                    compiler,
                    new LoadVariableInstruction(0, 0, '', struct),
                  )
                  this.pushInstruction(
                    compiler,
                    new StoreStructFieldInstruction(
                      index + place,
                      i,
                      hasKey,
                      false,
                    ),
                  )
                }
              } else {
                // handle the case of nested struct/array to remove excessive instructions
                // TODO(#44): Change this completely to handle nested structs/arrays correctly
                if (
                  !(fieldType instanceof ArrayType) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreArrayElementInstruction
                  ) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreStructFieldInstruction
                  )
                ) {
                  const index = [...struct.fields.keys()].indexOf(
                    Object.values(this.body.elements[i])[0].identifier,
                  )
                  let place = 0
                  for (let i = 0; i < index; i++) {
                    const field = [...struct.fields.values()][i]
                    if (
                      field instanceof DeclaredType &&
                      field.type[0] instanceof StructType
                    ) {
                      place += [...field.type[0].fields.values()].length
                    } else {
                      place++
                    }
                  }
                  if (place > 0) place--
                  // instruction correction to ensure that struct fields are stored correctly
                  this.pushInstruction(
                    compiler,
                    new LoadVariableInstruction(0, 0, '', struct),
                  )
                  this.pushInstruction(
                    compiler,
                    new StoreStructFieldInstruction(
                      index + place,
                      i,
                      hasKey,
                      false,
                    ),
                  )
                }
              }
            } else {
              // continue on from previous index and handle the case of nested struct/array
              // to remove excessive instructions
              // TODO(#44): Change this completely to handle nested structs/arrays correctly
              if (
                compiler.instructions[
                  compiler.instructions.length - 2
                ] instanceof StoreStructFieldInstruction
              ) {
                if (
                  !(fieldType instanceof ArrayType) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreArrayElementInstruction
                  ) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreStructFieldInstruction
                  )
                ) {
                  // instruction correction to ensure that struct fields are stored correctly
                  this.pushInstruction(
                    compiler,
                    new LoadVariableInstruction(0, 0, '', struct),
                  )
                  this.pushInstruction(
                    compiler,
                    new StoreStructFieldInstruction(
                      1 +
                        (
                          compiler.instructions[
                            compiler.instructions.length - 3
                          ] as StoreStructFieldInstruction
                        ).index,
                      i,
                      hasKey,
                      false,
                    ),
                  )
                }
              } else if (
                compiler.instructions[
                  compiler.instructions.length - 2
                ] instanceof StoreArrayElementInstruction
              ) {
                // continue on from previous index and handle the case of nested struct/array
                // to remove excessive instructions
                // TODO(#44): Change this completely to handle nested structs/arrays correctly
                if (
                  !(fieldType instanceof ArrayType) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreArrayElementInstruction
                  ) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreStructFieldInstruction
                  )
                ) {
                  // instruction correction to ensure that struct fields are stored correctly
                  this.pushInstruction(
                    compiler,
                    new LoadVariableInstruction(0, 0, '', struct),
                  )
                  this.pushInstruction(
                    compiler,
                    new StoreStructFieldInstruction(
                      1 +
                        (
                          compiler.instructions[
                            compiler.instructions.length - 3
                          ] as StoreArrayElementInstruction
                        ).index,
                      i,
                      hasKey,
                      false,
                    ),
                  )
                }
              } else {
                // handle the case of nested struct/array to remove excessive instructions
                // TODO(#44): Change this completely to handle nested structs/arrays correctly
                if (
                  !(fieldType instanceof ArrayType) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreArrayElementInstruction
                  ) &&
                  !(
                    compiler.instructions[
                      compiler.instructions.length - 1
                    ] instanceof StoreStructFieldInstruction
                  )
                ) {
                  // instruction correction to ensure that struct fields are stored correctly
                  this.pushInstruction(
                    compiler,
                    new LoadVariableInstruction(0, 0, '', struct),
                  )
                  this.pushInstruction(
                    compiler,
                    new StoreStructFieldInstruction(i, i, hasKey, false),
                  )
                }
              }
            }
          }
        }
      }
    }
    return struct
  }
}

/**
 * Function to count the number of primitive variables inside a StructLiteralToken.
 * @param x StructLiteralToken to count inside of
 * @param c accumulated count so far
 * @returns number of primitive variables in x
 */
function fieldCounterStruct(x: StructLiteralToken, c: number) {
  for (let i = 0; i < x.body.elements.length; i++) {
    if (Object.values(x.body.elements[i])[1] instanceof LiteralValueToken) {
      c = fieldCounterLiteral(Object.values(x.body.elements[i])[1], c)
    } else if (
      Object.values(x.body.elements[i])[1] instanceof PrimaryExpressionToken &&
      Object.values(x.body.elements[i])[1].operand instanceof StructLiteralToken
    ) {
      c = fieldCounterStruct(Object.values(x.body.elements[i])[1].operand, c)
    } else {
      c++
    }
  }
  return c
}

/**
 * Function to count the number of primitive variables inside a LiteralValueToken.
 * @param x LiteralValueToken to count inside of
 * @param c accumulated count so far
 * @returns number of primitive variables in x
 */
function fieldCounterLiteral(x: LiteralValueToken, c: number) {
  for (let i = 0; i < x.elements.length; i++) {
    const elements = x.elements[i]
    if (elements instanceof LiteralValueToken) {
      c = fieldCounterLiteral(elements, c)
    } else if (
      elements instanceof PrimaryExpressionToken &&
      elements.operand instanceof StructLiteralToken
    ) {
      c = fieldCounterStruct(elements.operand, c)
    } else {
      c++
    }
  }
  return c
}

/**
 * Handles the loading of instructions into the instruction set with the correct index
 * @param compiler compiler
 * @param type ArrayType of the array or DeclaredType of the struct
 * @param offset accumulated offset from caller function
 * @returns new offset after handling instructions
 */
function handleInstructions(
  compiler: Compiler,
  type: ArrayType | DeclaredType,
  offset: number,
): number {
  if (
    !((type as ArrayType).element instanceof ArrayType) &&
    !(
      (type as ArrayType).element instanceof DeclaredType &&
      ((type as ArrayType).element as DeclaredType).type[0] instanceof
        StructType
    ) &&
    !(
      compiler.instructions[compiler.instructions.length - 1] instanceof
      StoreArrayElementInstruction
    ) &&
    !(
      compiler.instructions[compiler.instructions.length - 1] instanceof
      StoreStructFieldInstruction
    )
  ) {
    if (
      compiler.instructions[compiler.instructions.length - 2] instanceof
      StoreArrayElementInstruction
    ) {
      // instruction correction to ensure the storing of array elements are in the correct place
      compiler.instructions.push(new LoadVariableInstruction(0, 0, '', type))
      compiler.instructions.push(
        new StoreArrayElementInstruction(
          1 +
            (
              compiler.instructions[
                compiler.instructions.length - 3
              ] as StoreArrayElementInstruction
            ).index,
          false,
        ),
      )
    } else if (
      compiler.instructions[compiler.instructions.length - 2] instanceof
      StoreStructFieldInstruction
    ) {
      // instruction correction to ensure the storing of array elements are in the correct place
      compiler.instructions.push(new LoadVariableInstruction(0, 0, '', type))
      compiler.instructions.push(
        new StoreArrayElementInstruction(
          1 +
            (
              compiler.instructions[
                compiler.instructions.length - 3
              ] as StoreStructFieldInstruction
            ).index,
          false,
        ),
      )
    } else {
      compiler.instructions.push(new LoadVariableInstruction(0, 0, '', type))
      compiler.instructions.push(
        new StoreArrayElementInstruction(offset, false),
      )
    }
    return offset + 1
  }
  return offset
}

# Implementation

go-slang runs [Go](https://go.dev/ref/spec) programs on a virtual machine written in TypeScript. It extends [go-virtual-machine](https://github.com/huajun07/go-virtual-machine) by Teow Hua Jun and Lim An Jun (CS4215, AY2023/24 Semester 2). The paths below are in `src/go-virtual-machine-main/virtual-machine`.

## From program to execution

<img width="681" alt="tombstone diagram of the compilation and execution steps" src="https://github.com/user-attachments/assets/1c265bd9-072c-4b43-b8a4-0a5d1361847e" />

1. **Semicolon insertion** (`index.ts`): before parsing, semicolons are added at the ends of lines, following Go's [rules](https://go.dev/ref/spec#Semicolons).
2. **Parsing** (`compiler/parser.peggy`): a [Peggy](https://peggyjs.org/) grammar turns the program into a syntax tree of tokens (`compiler/tokens`).
3. **Compilation** (`compiler/tokens`, `executor`): the tokens produce virtual machine instructions, checking types and names on the way.
4. **Execution** (`runtime`): the instructions (`executor/instructions`) are run.

The app offers two ways to run a program. The default is **multithreaded**: a scheduler runs goroutines on web workers (`runtime/scheduler.ts`), with the memory in shared buffers, so the page must be cross-origin isolated (`src/setupProxy.js` sets the headers for local development). The other runs everything in one thread (`runtime/process.ts`).

## Supported features

### Functions returning multiple values at once

Typically, in most programming languages, they only allow you to return 1 value from a function. If you wanted to have it return multiple values, you would need to wrap it in a data structure and return that data structure.
However, in Go, there is no need for that. You can simply assign the same number of variables at the left hand side of the assignment statement as the number of return values by the function call on the right hand side of the statement.
The following code will be permissible in Go:

```go
package main
import "fmt"

func help() (int, int) {
    return 2, 6
}

func main() {
    a, b := help()
    fmt.Println(a, b) // prints 2, 6
}
```

Return values are implemented by simply pushing them onto the operand stack (OS). After which, there will be a LoadVariableInstruction to load the variable which is to be assigned that value, then StoreInstruction must be the next instruction to pop the variable and the value to store the value in that variable.

### Goroutines

Goroutines are just like threads but they are much more lightweight. They can be used in this way:

```go
package main
import "fmt"

func help() {
    fmt.Println("Hello World")
}

func main() {
    go help()
}
```

Of course, just like threads in other programming languages, this program will most likely not result in any output, as the main context exits before the goroutine can be executed. For the goroutine to be executed, we have to let the runtime system perform context switching into the goroutine's context before the main context exits. This can be achieved either by forcing the main context to perform busy waiting, or through the use of `sync.WaitGroup`.

```go
package main
import "fmt"
import "sync"

var wg sync.WaitGroup

func help() {
    fmt.Println("Hello World")
    wg.Done()
}

func main() {
    wg.Add(1)
    go help()
    wg.Wait()
}
```

`sync.WaitGroup` has 3 functions implemented: Add(), Wait() and Done().

- Wait(): Forces a context to block (wait) until the WaitGroup's variable counter is 0
- Add(): Increments the WaitGroup's variable counter by the specified integer, **it cannot be negative**
- Done(): Decrements the WaitGroup's variable counter by 1. **Cannot decrement a WaitGroup's variable counter of 0**.

In the case of accessing "critical sections" (sections where it is important that only 1 context can access it at any time), we can use `sync.Mutex`.

```go
package main
import "fmt"
import "sync"

var dollar int
var wg sync.WaitGroup
var mu sync.Mutex

func steal() {
    mu.Lock()
    dollar = dollar - 10
    mu.Unlock()
    wg.Done()
}

func main() {
    dollar = 100
    for i := 0; i < 10; i++ {
        wg.Add(1)
        go steal()
    }
    wg.Wait()
}
```

`sync.Mutex` has 2 functions implemented: Lock() and Unlock().

- Lock(): Locks an unlocked mutex. If the mutex is already locked, the context will be blocked until it is unlocked.
- Unlock(): Unlocks a locked mutex. If the mutex is already unlocked, it will panic (runtime error).

### Defer statements

Defer statements basically defer the operation until the function returns. It is useful and convenient for writing code that will execute after the function ends. **Defer statements must be function calls**.

### Structs

A struct is a data structure found in common programming languages. A struct can be declared either as a declared type or as an anonymous struct.

```go
package main
import "fmt"

type Person struct {
    Name string
    Age int
}

func main() {
    a := Person{Name: "John", Age: 30} // declared type with key
    b := Person{"Tom", 33} // declared type without key, fields must be in the same sequence as the declared type
    c := struct{
        Name string
        Age int
    }{"Jack", 40} // anonymous struct
    fmt.Println(a) // returns {John 30}
    fmt.Println(b) // returns {Tom 33}
    fmt.Println(c) // returns {Jack 40}
}
```

To access a field in the struct, we use the dot operator. Using the above example:

```go
fmt.Println(a.Name) // returns John
fmt.Println(b.Age) // returns 33
fmt.Println(c.Name) // returns Jack
fmt.Println(c.Age) // returns 40
```

In the memory system, structs are represented as a StructNode with pointers pointing to its fields.
<img width="493" alt="structnode" src="https://github.com/user-attachments/assets/bafae341-bae6-4474-a81a-7512a3ac44b9" />

### Pointers

Pointers are variables that store the address of other variables. In Go, we can obtain addresses of either variables or pointers, and indirect (dereference) a pointer to get the value of the variable.

To get the pointer, we use the ampersand (&) unary operator. To indirect a pointer, we use the star (\*) unary operator.

```go
a := 3
b := &a // pointer to a which stores address of a
c := *b // indirect pointer b to get the value of a
```

In the case of arrays and structs, we can pass them into functions if functions require arguments of the pointer types instead of the array or struct. If the functions use pointer types as arguments, **the underlying array or struct will be mutable** (meaning it will also affect the original copy in the caller function). If it is not using a pointer type, then the underlying array or struct will be immutable (meaning it will only affect the copy in the callee function). When we use the dot operator on pointers to arrays or structs, **Go will automatically indirect them**, so there is no need to use the \* unary operator to access the field or array element.

Pointers are represented as a ReferenceNode, where it points to the variable it is pointing to.
<img width="561" alt="pointer" src="https://github.com/user-attachments/assets/0585f788-39ec-47a4-8af5-abfcf4222871" />

## Memory

The heap (`heap/index.ts`) is managed by a buddy allocator: a block is halved until halving it again would make it smaller than what is needed.

It uses Nodes (**not to be confused with NodeJS, thus we use BaseNode in the codebase**), which are basically pointers by themselves so that the runtime system can recognise which data type the variable is. As such, arrays and structs have their own ArrayNode and StructNode to be able to tell the difference between an array or struct and a primitive. (An ArrayNode or StructNode basically stores pointers to its children, which are the elements or fields).

Garbage is collected either by mark-and-sweep, which stops the program, or by a concurrent tri-color collector, which the multithreaded runtime uses (in a worker of its own, `runtime/workerGC.ts`) and the single-threaded runtime offers as an option. A collection starts when memory use reaches a target or an allocation fails.

In the case of structs and arrays, the memory for all the fields or elements **must be allocated all at once**. It cannot be allocated bit by bit due to the buddy memory allocation system, which will most likely result in fragmentation. Thus, in those case, we will have to get the total size, allocate all at once, and manually tweak each memory location. The diagram on the top shows the incorrect allocation, while the diagram at the bottom shows the correct allocation.
![image](https://github.com/user-attachments/assets/58df0527-1260-468e-8b97-86c7305afb65)

In the case of structs, this should be the memory allocation:

<img width="274" alt="struct memory" src="https://github.com/user-attachments/assets/298712b5-c2ee-4b8b-8aab-1fc2b3313a99" />

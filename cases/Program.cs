// dotnet run -- schema.graphql case1.graphql
using HotChocolate.Execution;
using Microsoft.Extensions.DependencyInjection;

var executor = await new ServiceCollection()
    .AddGraphQL()
    .AddDocumentFromString(File.ReadAllText(args[0]))
    // schema-first fields need some resolver before Hot Chocolate will build; only introspection runs here
    .UseField(next => next)
    .ModifyOptions(o => o.EnableSemanticIntrospection = true)
    .BuildRequestExecutorAsync();

var result = await executor.ExecuteAsync(File.ReadAllText(args[1]));
Console.WriteLine(result.ToJson());
